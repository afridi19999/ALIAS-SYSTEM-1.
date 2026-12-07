import { AdminCommunicationAgent } from "@/lib/ai/admin-communication-agent";
import {
  BusinessDiagnosis,
  BusinessStage,
  ClientLanguage,
  MarketingProblemDiagnosis,
} from "./types";

export class BusinessAnalyzer {
  /**
   * Detects whether the user is writing in Bangla script, Banglish (Romanized Bengali), or English.
   */
  static detectLanguage(text: string): ClientLanguage {
    if (!text) return "en";
    if (/[\u0980-\u09FF]/.test(text)) {
      return "bn";
    }
    const banglishMarkers =
      /\b(ami|amader|amar|apni|apnar|taka|mash|mas|korbo|korte|chai|achhe|ache|nai|kono|bujhtesi|bujtaci|ki|kivabe|keno|lagbe|dorkar|shuru|bebsha|byabsha|dukan|khulbo|kinbo|bikri)\b/i;
    if (banglishMarkers.test(text)) {
      return "banglish";
    }
    return "en";
  }

  /**
   * Analyzes business stage, marketing problem, customer psychology, and positioning
   * across any industry without hardcoded single-vertical assumptions.
   */
  static analyze(
    userMessage: string,
    history: { sender: string; content: string }[],
    artifact: any
  ): BusinessDiagnosis {
    const clientTranscript = [
      ...history.filter((m) => m.sender === "user").map((m) => m.content),
      userMessage,
    ].join(" ");

    const businessName =
      artifact?.client?.company_name ||
      artifact?.sections?.business_profile?.company_name?.value ||
      "";

    // Reuse existing 11-sector IndustryProfile engine from AdminCommunicationAgent
    const profile = AdminCommunicationAgent.inferIndustryProfile(
      clientTranscript,
      businessName,
      artifact
    );

    const lower = clientTranscript.toLowerCase();

    // 1. Business Stage
    let businessStage: BusinessStage = "unknown";
    if (
      lower.includes("don't have any client") ||
      lower.includes("dont have any client") ||
      lower.includes("no client") ||
      lower.includes("amar kono client nai") ||
      lower.includes("kono client nai") ||
      lower.includes("just starting") ||
      lower.includes("new business") ||
      lower.includes("launching") ||
      lower.includes("first client") ||
      lower.includes("নতুন ব্যবসা")
    ) {
      businessStage = "pre_launch_no_clients";
    } else if (
      lower.includes("scale") ||
      lower.includes("scaling") ||
      lower.includes("grow faster") ||
      lower.includes("increase roas")
    ) {
      businessStage = "scaling_growth";
    } else if (
      lower.includes("failed") ||
      lower.includes("no sales") ||
      lower.includes("not converting") ||
      lower.includes("wasted") ||
      lower.includes("drop")
    ) {
      businessStage = "retargeting_recovery";
    } else if (
      lower.includes("existing") ||
      lower.includes("regular") ||
      lower.includes("already selling") ||
      lower.includes("1 year") ||
      lower.includes("months")
    ) {
      businessStage = "early_traction";
    }

    // 2. Marketing Problem Diagnosis
    let primaryProblem: MarketingProblemDiagnosis = "general_growth";
    let problemSummary = `Expanding qualified reach and conversion efficiency for ${profile.sectorLabel}.`;

    if (businessStage === "pre_launch_no_clients") {
      primaryProblem = "zero_pipeline_awareness";
      problemSummary = `Zero existing customer pipeline: needs fast trust-building, clear offer positioning, and direct-response lead/order generation rather than broad brand-only spending.`;
    } else if (
      lower.includes("not converting") ||
      lower.includes("inbox") ||
      lower.includes("no orders") ||
      lower.includes("click but no buy") ||
      lower.includes("abandon")
    ) {
      primaryProblem = "conversion_drop_off";
      problemSummary = `Conversion bottleneck (${profile.funnelBottlenecks}): traffic/interest is not turning into completed ${profile.conversionGoal}.`;
    } else if (
      lower.includes("expensive") ||
      lower.includes("high cost") ||
      lower.includes("cac") ||
      lower.includes("roas") ||
      lower.includes("wasted")
    ) {
      primaryProblem = "high_cac_or_low_roas";
      problemSummary = `Acquisition efficiency gap: ad spend needs tighter audience segmentation, stronger creative hooks, and KPI tracking (${profile.kpiBenchmark}).`;
    } else if (
      lower.includes("lead") ||
      lower.includes("demo") ||
      lower.includes("client") ||
      lower.includes("inquiry")
    ) {
      primaryProblem = "lead_generation_bottleneck";
      problemSummary = `Pipeline volume bottleneck: requires consistent flow toward ${profile.conversionGoal}.`;
    } else if (!artifact?.client?.usp && !artifact?.product_service?.pain_point_solved) {
      primaryProblem = "unclear_positioning";
      problemSummary = `Differentiation is not yet articulated; clarifying the core pain point solved will lower acquisition costs.`;
    }

    // 3. Customer Psychology
    const customerPsychology =
      profile.sector === "B2B_SAAS" || profile.sector === "SOFTWARE" || profile.sector === "DIGITAL_AGENCY"
        ? `Decision-makers (${profile.targetPersonaNoun}) evaluate ROI, implementation risk, and social proof before booking a demo or call.`
        : profile.sector === "HEALTHCARE" || profile.sector === "EDUCATION"
        ? `Prospective buyers (${profile.targetPersonaNoun}) prioritize credibility, verified outcomes, and transparent guidance before committing.`
        : `Buyers (${profile.targetPersonaNoun}) respond to visual proof of quality, clear pricing/offers, and low-friction ordering (e.g., Messenger/COD or fast checkout).`;

    // 4. Positioning Opportunity
    const usp =
      artifact?.client?.usp ||
      artifact?.sections?.product_offering?.usp?.value ||
      artifact?.product_service?.pain_point_solved ||
      "";
    const positioningOpportunity = usp
      ? `Anchor messaging around client's core differentiator ("${usp}") paired with ${profile.creativeFormats}.`
      : `Position ${profile.offeringNoun} around solving the primary bottleneck (${profile.funnelBottlenecks}) using ${profile.creativeFormats}.`;

    const keyAssumptions: string[] = [];
    if (businessStage === "unknown") {
      keyAssumptions.push("Business maturity stage not explicitly stated; assuming early-stage growth focus.");
    }
    if (!artifact?.client?.industry && profile.sector === "GENERAL_COMMERCIAL") {
      keyAssumptions.push("Specific industry vertical not yet confirmed by client.");
    }

    return {
      sector: profile.sector,
      sectorLabel: profile.sectorLabel,
      businessStage,
      primaryProblem,
      problemSummary,
      customerPsychology,
      positioningOpportunity,
      keyAssumptions,
    };
  }
}
