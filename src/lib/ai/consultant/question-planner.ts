import {
  BusinessDiagnosis,
  ClientLanguage,
  ConsultantRecommendationSet,
  ContradictionItem,
  QuestionPlan,
} from "./types";

export class QuestionPlanner {
  /**
   * Computes answered vs missing fields from both `sections` and legacy `Artifact1` fields,
   * prevents duplicate questions, prioritizes contradictions, and plans ONE meaningful question.
   */
  static plan(params: {
    artifact: any;
    language: ClientLanguage;
    diagnosis: BusinessDiagnosis;
    contradictions: ContradictionItem[];
    recommendations: ConsultantRecommendationSet | null;
    history: { sender: string; content: string }[];
  }): QuestionPlan {
    const { artifact, language, diagnosis, contradictions, recommendations } = params;

    const companyName =
      artifact?.sections?.business_profile?.company_name?.value ||
      artifact?.client?.company_name ||
      "";
    const validCompany = Boolean(companyName && companyName.trim().length >= 2 && companyName.toLowerCase() !== "name");

    const productName =
      artifact?.sections?.product_offering?.name?.value ||
      artifact?.product_service?.name ||
      "";
    const hasProduct = Boolean(productName && productName.trim().length > 0);

    const objective =
      artifact?.sections?.campaign_objectives?.primary_objective?.value ||
      artifact?.campaign?.objective ||
      "";
    const hasObjective = Boolean(objective && objective.trim().length > 0);

    const audienceLoc =
      artifact?.sections?.target_audience?.location?.value ||
      artifact?.target_audience?.location ||
      "";
    const audienceAge =
      artifact?.sections?.target_audience?.age_range?.value ||
      artifact?.target_audience?.age_range ||
      "";
    const audienceDesc =
      artifact?.sections?.target_audience?.description?.value ||
      artifact?.target_audience?.description ||
      "";
    const hasAudience = Boolean(audienceLoc || audienceAge || audienceDesc);

    const budgetAmt =
      artifact?.sections?.budget_allocation?.total_budget?.value ??
      artifact?.budget?.amount ??
      null;
    const budgetType =
      artifact?.sections?.budget_allocation?.budget_type?.value ||
      artifact?.budget?.type ||
      "unspecified";
    const hasBudget = Boolean(budgetAmt) || budgetType === "unknown";

    const duration =
      artifact?.sections?.execution_timeline?.duration?.value ||
      artifact?.timeline?.duration ||
      "";
    const hasTimeline = Boolean(duration && duration.trim().length > 0);

    const answeredFields: string[] = [];
    const missingCoreFields: string[] = [];

    if (validCompany) answeredFields.push("company/brand name");
    else missingCoreFields.push("company/brand name");

    if (hasProduct) answeredFields.push("product or service name");
    else missingCoreFields.push("product or service name");

    if (hasObjective) answeredFields.push("campaign objective");
    else missingCoreFields.push("campaign objective");

    if (hasAudience) answeredFields.push("target audience");
    else missingCoreFields.push("target audience");

    if (hasBudget) answeredFields.push("budget");
    else missingCoreFields.push("budget");

    if (hasTimeline) answeredFields.push("timeline");
    else missingCoreFields.push("timeline");

    // Secondary strategic fields (tracked so prompt knows what is still useful)
    const missingStrategicFields: string[] = [];
    if (!artifact?.product_service?.price && !artifact?.sections?.product_offering?.pricing?.value) {
      missingStrategicFields.push("product pricing");
    }
    if (!artifact?.client?.usp && !artifact?.sections?.product_offering?.usp?.value) {
      missingStrategicFields.push("unique selling proposition (USP)");
    }

    // Priority 1: Resolve contradiction before advancing
    if (contradictions.length > 0) {
      const topConflict = contradictions[0];
      return {
        answeredFields,
        missingCoreFields,
        missingStrategicFields,
        nextQuestionField: topConflict.fieldPath,
        nextQuestionText: topConflict.clarificationQuestion,
        quickReplies: [
          `Use ${topConflict.newValue}`,
          `Keep ${topConflict.previousValue}`,
        ],
        isReadyForConfirmation: false,
      };
    }

    const companyLabel = validCompany ? companyName.trim() : "your business";
    const isB2B =
      diagnosis.sector === "B2B_SAAS" ||
      diagnosis.sector === "SOFTWARE" ||
      diagnosis.sector === "DIGITAL_AGENCY";

    // Priority 2: Ask ONE meaningful missing core question in the client's language
    let nextQuestionField: string | null = null;
    let nextQuestionText = "";
    let quickReplies: string[] = [];

    if (!validCompany) {
      nextQuestionField = "company/brand name";
      nextQuestionText =
        language === "bn"
          ? "আপনার ব্যবসা বা ব্র্যান্ডের নাম কী এবং আপনারা মূলত কোন ধরনের পণ্য বা সেবা বিক্রি করছেন?"
          : language === "banglish"
          ? "Apnar business ba brand er naam ki, ar apnara muloto ki product ba service offer korchen?"
          : "To tailor your marketing strategy, what is your company or brand name?";
      quickReplies = [
        "Qrew (B2B SaaS)",
        "TechFlow (Software)",
        "Jersey Camp BD (Sports Apparel)",
        "UrbanThread (Streetwear)",
      ];
    } else if (!hasProduct) {
      nextQuestionField = "product or service name";
      nextQuestionText =
        language === "bn"
          ? `${companyLabel}-এর কোন নির্দিষ্ট পণ্য বা সার্ভিসটি নিয়ে আমরা এই ক্যাম্পেইন চালাব?`
          : language === "banglish"
          ? `${companyLabel} er kon specific product ba service niye amra ei campaign ta chalabo?`
          : `What specific product or service from ${companyLabel} would you like to promote as the main focus of this campaign?`;
      quickReplies = isB2B
        ? ["Office & Agency Management Platform", "B2B SaaS Workflow Tool", "Business Automation Software"]
        : ["Sports & Football Jerseys", "Premium Oversized T-Shirts", "Custom Product Bundle"];
    } else if (!hasObjective) {
      nextQuestionField = "campaign objective";
      const stageNote =
        diagnosis.businessStage === "pre_launch_no_clients"
          ? language === "bn"
            ? `যেহেতু ${companyLabel} নতুন শুরু হচ্ছে এবং প্রথম কাস্টমার/ক্লায়েন্ট আনা জরুরি, `
            : language === "banglish"
            ? `Jehetu ${companyLabel} notun shuru hocche ebong prothom client ana joruri, `
            : `Since ${companyLabel} is building its initial client pipeline, `
          : "";
      nextQuestionText =
        language === "bn"
          ? `${stageNote}এই ক্যাম্পেইন থেকে আপনার মূল লক্ষ্য কী—সরাসরি সেলস, লিড/ডেমো বুকিং, নাকি ব্র্যান্ড সচেতনতা?`
          : language === "banglish"
          ? `${stageNote}ei campaign theke apnar primary goal ki — direct sales, lead/demo booking, naki brand awareness?`
          : `${stageNote}what is the primary commercial objective for this campaign (e.g., direct sales, qualified lead/demo generation, or brand awareness)?`;
      quickReplies = isB2B
        ? ["Acquire Initial Agency Clients", "Book Software Demos & Trials", "B2B Lead Generation"]
        : ["Direct Online Store Sales", "Lead Generation & Inquiries", "Brand Awareness & Reach"];
    } else if (!hasAudience) {
      nextQuestionField = "target audience";
      nextQuestionText =
        language === "bn"
          ? `${companyLabel}-এর আদর্শ কাস্টমার কারা (বয়স, লোকেশন যেমন ঢাকা বা সারা বাংলাদেশ, এবং তাদের পেশা বা চাহিদা)?`
          : language === "banglish"
          ? `${companyLabel} er ideal target audience kara (age group, location jemon Dhaka ba shara Bangladesh, ar tader profile)?`
          : `Who is your ideal target audience for ${companyLabel} (age group, geographic location, and key customer profile)?`;
      quickReplies = isB2B
        ? ["Agencies & Corporate Offices", "Founders & Operations Managers", "Dhaka & Global Tech Companies"]
        : ["Youth & Students (18-28) in Dhaka", "All Bangladesh (Ages 18-35)", "Urban Working Professionals"];
    } else if (!hasBudget) {
      nextQuestionField = "budget";
      const recHint = recommendations?.budgetAllocationSuggestion
        ? ` (${recommendations.budgetAllocationSuggestion})`
        : "";
      nextQuestionText =
        language === "bn"
          ? `${companyLabel}-এর ক্যাম্পেইনের জন্য আপনার আনুমানিক অ্যাড বাজেট কত (BDT বা USD)? না জানলে "জানি না" বলুন, আমি রিসার্চ-ভিত্তিক সাজেশন দেব।`
          : language === "banglish"
          ? `${companyLabel} er campaign er jonno apnar approximate ad budget koto (BDT ba USD)? Na janle "jani na" bolun, ami recommend kore dibo.`
          : `What advertising budget do you have in mind for ${companyLabel} (in BDT or USD)? If you're unsure, say "I don't know" and I will recommend a starting test budget.${recHint}`;
      quickReplies = ["30,000 BDT", "50,000 BDT", "100,000 BDT", "I don't know yet (Please recommend)"];
    } else if (!hasTimeline) {
      nextQuestionField = "timeline";
      nextQuestionText =
        language === "bn"
          ? "এই ক্যাম্পেইনটি কত দিন বা কত মাস চালানোর পরিকল্পনা করছেন (যেমন: ২ সপ্তাহ, ১ মাস, বা ৩ মাস)?"
          : language === "banglish"
          ? "Ei campaign ta koto din ba koto mash chalanor plan korchen (jemon 2 weeks, 1 month, ba 3 months)?"
          : "What timeline or duration are you planning for this campaign (e.g., 2 weeks, 1 month, or 3 months)?";
      quickReplies = ["2 Weeks", "1 Month", "2 Months", "Seasonal (1-3 Months)"];
    } else {
      // Ready for confirmation — include concise strategic recommendation summary
      const recSummary = recommendations
        ? ` Recommended Channels (AI Suggestion): ${recommendations.recommendedChannels
            .map((c) => c.channel)
            .join(", ")}. Primary KPIs: ${recommendations.recommendedKpis.join(", ")}.`
        : "";
      nextQuestionText =
        language === "bn"
          ? `✓ সব প্রয়োজনীয় তথ্য সংগ্রহ সম্পন্ন হয়েছে!${recSummary} অনুগ্রহ করে ডানদিকের প্যানেল থেকে তথ্যগুলো রিভিউ করে 'Review & Confirm' বাটনে ক্লিক করুন।`
          : language === "banglish"
          ? `✓ Shob essential campaign info collect hoye geche!${recSummary} Please right panel theke details review kore 'Review & Confirm' button e click korun.`
          : `✓ All essential campaign facts have been collected!${recSummary} Please review the summary on the right panel and click 'Review & Confirm' when ready.`;
      quickReplies = ["Review & Confirm Artifact-1", "Actually, update our budget", "Actually, update our timeline"];
    }

    return {
      answeredFields,
      missingCoreFields,
      missingStrategicFields,
      nextQuestionField,
      nextQuestionText,
      quickReplies,
      isReadyForConfirmation: missingCoreFields.length === 0 && contradictions.length === 0,
    };
  }
}
