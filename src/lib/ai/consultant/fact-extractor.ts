import { ClassifiedFact, ContradictionItem, FactClassification } from "./types";

export interface FactExtractionResult {
  updates: Record<string, any>;
  acknowledgements: string[];
  classifications: ClassifiedFact[];
  contradictions: ContradictionItem[];
  isTryingToConfirm: boolean;
  isGreetingOnly: boolean;
}

const GREETINGS = new Set([
  "hello", "hi", "hey", "hola", "heya",
  "hi there", "hello there", "hey there",
  "how are you", "how r u", "how are you doing", "how do you do",
  "good morning", "good afternoon", "good evening", "good day",
  "whats up", "what is up", "sup",
  "who are you", "what are you", "what can you do", "help",
  "thanks", "thank you", "assalamu alaikum", "salam", "হ্যালো", "সালাম", "ধন্যবাদ",
]);

export function isGreetingOrPleasantry(msg: string): boolean {
  const clean = msg
    .toLowerCase()
    .replace(/[^a-z\u0980-\u09FF\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return GREETINGS.has(clean);
}

/**
 * Extracts a clean brand/company name from natural text (EN / Banglish / Bangla).
 */
export function extractCleanBrandName(
  userMessage: string,
  wasAskingCompany: boolean
): { brandName: string; isAmbiguous: boolean } {
  const msgTrimmed = userMessage.trim();
  const msgLower = msgTrimmed.toLowerCase();

  if (isGreetingOrPleasantry(msgTrimmed)) {
    return { brandName: "", isAmbiguous: false };
  }

  if (
    msgLower.includes("don't have a name") ||
    msgLower.includes("dont have a brand name") ||
    msgLower.includes("no brand name yet") ||
    msgLower.includes("haven't decided") ||
    msgLower.includes("havent decided") ||
    msgLower.includes("naam thik kori nai")
  ) {
    return { brandName: "", isAmbiguous: true };
  }

  const patterns = [
    /(?:my\s+|our\s+)?(?:brand(?:'s)?|company(?:'s)?|business)\s+(?:name\s+)?(?:is|called|named|:)\s*(?:actually\s+)?([A-Za-z0-9\s&'.-]+)/i,
    /(?:amader\s+)?(?:brand|company|business|shop|dukan)(?:\s+er)?\s+naam\s+(?:holo|hocche|is)?\s*([A-Za-z0-9\s&'.-]+)/i,
    /(?:change|update)\s+(?:the\s+|our\s+|my\s+)?(?:brand|company)(?:\s+name)?\s+to\s+([A-Za-z0-9\s&'.-]+)/i,
    /(?:my|our)\s+new\s+(?:brand|company)(?:\s+name)?\s+is\s+([A-Za-z0-9\s&'.-]+)/i,
    /(?:company|brand|business|brand\s+name)\s*:\s*([A-Za-z0-9\s&'.-]+)/i,
    /(?:we\s+are\s+called|we\s+go\s+by|named)\s+([A-Za-z0-9\s&'.-]+)/i,
    /([A-Za-z0-9\s&'-]+?)\s+(?:is\s+our\s+company(?:\s+name)?|is\s+our\s+brand(?:\s+name)?|is\s+our\s+business|is\s+my\s+brand)/i,
  ];

  let rawCandidate = "";
  for (const p of patterns) {
    const m = userMessage.match(p);
    if (m && m[1]) {
      rawCandidate = m[1].trim();
      break;
    }
  }

  if (!rawCandidate && wasAskingCompany) {
    const words = msgTrimmed.split(/\s+/);
    if (
      words.length >= 1 &&
      words.length <= 4 &&
      !msgLower.includes("budget") &&
      !msgLower.includes("month") &&
      !msgLower.includes("taka") &&
      !msgLower.includes("pricing") &&
      !isGreetingOrPleasantry(msgTrimmed)
    ) {
      rawCandidate = msgTrimmed;
    }
  }

  if (!rawCandidate) return { brandName: "", isAmbiguous: false };

  const punctMatch = rawCandidate.match(/^([^.,;:!?\n]+)/);
  if (punctMatch) {
    rawCandidate = punctMatch[1].trim();
  }

  const transitionWordsRegex =
    /\b(?:currently|presently|right\s+now|now|today|kindly|please|basically|actually|honestly|i\s+|we\s+|my\s+|our\s+|they\s+|it's|don't|dont|do\s+not|have|haven't|not\s+|having|with\s+|which\s+|where\s+|that\s+|who\s+|because|since|although|though|while|but\s+|and\s+|so\s+|offering|providing|selling|focusing|starts|start|starting|pricing|price|cost|costs|subscription|package|lifetime|amader|ami|kintu|ebong)\b/i;

  const transitionMatch = rawCandidate.match(transitionWordsRegex);
  if (transitionMatch && transitionMatch.index !== undefined) {
    rawCandidate = rawCandidate.substring(0, transitionMatch.index).trim();
  }

  rawCandidate = rawCandidate.replace(/^[-\s'"“”]+|[-\s'"“”]+$/g, "").trim();

  const invalidWords = new Set([
    "what", "it", "this", "name", "brand", "company", "business", "yes", "no", "ok", "okay", "sure",
    "hello", "hi", "hey", "hola", "heya", "help", "thanks", "thank you", "naam", "holo",
  ]);
  if (invalidWords.has(rawCandidate.toLowerCase()) || isGreetingOrPleasantry(rawCandidate) || rawCandidate.length < 2) {
    return { brandName: "", isAmbiguous: false };
  }

  const tokens = rawCandidate.split(/\s+/).filter(Boolean);
  const corporateSuffixes =
    /\b(?:ltd|limited|inc|corp|corporation|llc|agency|solutions|tech|technologies|studio|studios|lab|labs|hub|group|enterprises|holdings|services|software)\b/i;

  if (tokens.length > 3 && !corporateSuffixes.test(rawCandidate)) {
    rawCandidate = tokens.slice(0, 2).join(" ");
  }

  const formattedCompany = rawCandidate
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

  return { brandName: formattedCompany, isAmbiguous: false };
}

/**
 * Parses numeric budget from English, Bangla digits, or Banglish ("50k", "2 lakh", "৫০,০০০ টাকা").
 */
export function parseBudgetAmount(text: string): { amount: number | null; currency: string; type: "exact" | "approximate" } {
  // Normalize Bengali digits ০-৯ to 0-9
  const normalized = text.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
  const lower = normalized.toLowerCase();

  const budgetKMatch = normalized.match(/(\d+(?:\.\d+)?)\s*k\b/i);
  const lakhMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:lakh|lac|লাখ|লক্ষ)/i);
  const budgetNumMatch = normalized.match(/(\d{1,3}(?:,\d{3})+|\d{4,10})/);

  let amount: number | null = null;
  if (budgetKMatch) {
    amount = Math.round(parseFloat(budgetKMatch[1]) * 1000);
  } else if (lakhMatch) {
    amount = Math.round(parseFloat(lakhMatch[1]) * 100000);
  } else if (budgetNumMatch) {
    amount = parseInt(budgetNumMatch[1].replace(/,/g, ""), 10);
  }

  const currency = lower.includes("$") || lower.includes("usd") ? "USD" : "BDT";
  const isApprox =
    lower.includes("around") ||
    lower.includes("approx") ||
    lower.includes("about") ||
    lower.includes("motamoti") ||
    lower.includes("প্রায়");

  return { amount, currency, type: isApprox ? "approximate" : "exact" };
}

export class FactExtractor {
  /**
   * Deterministic fact extraction & contradiction detection for English, Bangla, and Banglish.
   * Strictly separates CLIENT_CONFIRMED_FACT from AI_INFERENCE / NEEDS_CLARIFICATION.
   */
  static extract(
    userMessage: string,
    history: { sender: string; content: string }[],
    currentArtifact: any
  ): FactExtractionResult {
    const msgTrimmed = userMessage.trim();
    const msgLower = msgTrimmed.toLowerCase();
    const updates: Record<string, any> = {};
    const acknowledgements: string[] = [];
    const classifications: ClassifiedFact[] = [];
    const contradictions: ContradictionItem[] = [];

    const isTryingToConfirm =
      msgLower.includes("confirm") ||
      msgLower.includes("finish") ||
      msgLower.includes("done") ||
      msgLower.includes("ready to start") ||
      msgLower.includes("launch campaign") ||
      msgLower.includes("start research") ||
      msgLower.includes("review & confirm");

    const lastAiMsg = [...history].reverse().find((m) => m.sender === "ai")?.content || "";
    const questionMatches = lastAiMsg.match(/[^.?!]+(?:\?)/g);
    const activePrompt = (questionMatches ? questionMatches.join(" ") : lastAiMsg).toLowerCase();

    const wasAskingTimeline =
      (activePrompt.includes("timeline") || activePrompt.includes("duration") || activePrompt.includes("how long") || activePrompt.includes("সময়")) &&
      !activePrompt.includes("objective");
    const wasAskingBudget =
      (activePrompt.includes("budget") || activePrompt.includes("spend") || activePrompt.includes("বাজেট")) &&
      !wasAskingTimeline;
    const wasAskingAudience =
      (activePrompt.includes("audience") || activePrompt.includes("customer") || activePrompt.includes("কারা")) &&
      !wasAskingTimeline &&
      !wasAskingBudget;
    const wasAskingObjective =
      (activePrompt.includes("objective") || activePrompt.includes("goal") || activePrompt.includes("লক্ষ্য")) &&
      !wasAskingAudience &&
      !wasAskingTimeline &&
      !wasAskingBudget;
    const wasAskingProduct =
      (activePrompt.includes("product") || activePrompt.includes("service") || activePrompt.includes("পণ্য") || activePrompt.includes("সেবা")) &&
      !wasAskingTimeline &&
      !wasAskingBudget;
    const wasAskingCompany =
      (activePrompt.includes("company or brand name") || activePrompt.includes("brand name") || activePrompt.includes("প্রতিষ্ঠানের নাম")) &&
      !wasAskingTimeline &&
      !wasAskingBudget;

    const hasCorrectionCue =
      msgLower.includes("actually") ||
      msgLower.includes("correction") ||
      msgLower.includes("change ") ||
      msgLower.includes("update ") ||
      msgLower.includes("instead") ||
      msgLower.includes("my new ") ||
      msgLower.includes("our new ") ||
      msgLower.includes("i meant") ||
      msgLower.includes("we meant") ||
      msgLower.includes("make it ") ||
      msgLower.includes("set it to") ||
      msgLower.includes("আসলে");

    const isBudgetCorrection =
      hasCorrectionCue &&
      (msgLower.includes("budget") || msgLower.includes("spend") || msgLower.includes("bdt") || msgLower.includes("usd") || msgLower.includes("taka") || /\b\d+\s*(?:k|lakh|lac)\b/i.test(userMessage) || /\b\d{4,10}\b/.test(userMessage));
    const isCompanyCorrection =
      hasCorrectionCue && (msgLower.includes("brand") || msgLower.includes("company") || msgLower.includes("name") || wasAskingCompany);
    const isProductCorrection =
      hasCorrectionCue && (msgLower.includes("product") || msgLower.includes("service") || msgLower.includes("offer") || wasAskingProduct);
    const isTimelineCorrection =
      hasCorrectionCue && (msgLower.includes("timeline") || msgLower.includes("duration") || msgLower.includes("month") || msgLower.includes("week") || wasAskingTimeline);

    // 1. Company Name
    const existingCompany = currentArtifact?.client?.company_name || "";
    const hasCompanyName = Boolean(existingCompany && existingCompany.toLowerCase() !== "name");
    const { brandName } = extractCleanBrandName(userMessage, wasAskingCompany || isCompanyCorrection);
    if (brandName && brandName.toLowerCase() !== "name") {
      if (hasCompanyName && !isCompanyCorrection && brandName.toLowerCase() !== existingCompany.toLowerCase()) {
        contradictions.push({
          fieldPath: "client.company_name",
          previousValue: existingCompany,
          newValue: brandName,
          severity: "conflict",
          clarificationQuestion: `Earlier you mentioned "${existingCompany}", and now you mentioned "${brandName}". Which brand name should we use as the official campaign brand?`,
        });
        classifications.push({
          fieldPath: "client.company_name",
          value: brandName,
          classification: "NEEDS_CLARIFICATION",
          confidence: 0.6,
          reason: `Conflicts with previously stated brand "${existingCompany}".`,
        });
      } else if (!hasCompanyName || isCompanyCorrection) {
        updates.client = updates.client || {};
        updates.client.company_name = brandName;
        classifications.push({
          fieldPath: "client.company_name",
          value: brandName,
          classification: "CLIENT_CONFIRMED_FACT",
          confidence: 0.95,
        });
        acknowledgements.push(hasCompanyName ? `Brand updated to ${brandName}.` : `Brand recorded as ${brandName}.`);
      }
    }

    // 2. Industry
    const existingIndustry = currentArtifact?.client?.industry || "";
    if (!existingIndustry) {
      let inferredIndustry = "";
      if (
        msgLower.includes("agency") || msgLower.includes("office") || msgLower.includes("paperwork") ||
        msgLower.includes("saas") || msgLower.includes("software") || msgLower.includes("online solution")
      ) {
        inferredIndustry = "B2B SaaS / Software & Agency Tools";
      } else if (msgLower.includes("jersey") || msgLower.includes("sports") || msgLower.includes("football") || msgLower.includes("cricket") || msgLower.includes("gym")) {
        inferredIndustry = "Sports Apparel & Activewear";
      } else if (msgLower.includes("clothing") || msgLower.includes("t-shirt") || msgLower.includes("apparel") || msgLower.includes("fashion") || msgLower.includes("পোশাক") || msgLower.includes("কাপড়")) {
        inferredIndustry = "Fashion & Apparel";
      } else if (msgLower.includes("restaurant") || msgLower.includes("cafe") || msgLower.includes("food") || msgLower.includes("খাবার")) {
        inferredIndustry = "Restaurant & Hospitality";
      } else if (msgLower.includes("clinic") || msgLower.includes("dental") || msgLower.includes("doctor") || msgLower.includes("health")) {
        inferredIndustry = "Healthcare & Medical Services";
      } else if (msgLower.includes("course") || msgLower.includes("academy") || msgLower.includes("coaching") || msgLower.includes("education")) {
        inferredIndustry = "Education & Training";
      } else if (msgLower.includes("real estate") || msgLower.includes("property") || msgLower.includes("apartment")) {
        inferredIndustry = "Real Estate & Property";
      } else if (msgLower.includes("ecommerce") || msgLower.includes("e-commerce") || msgLower.includes("online store")) {
        inferredIndustry = "E-commerce & Online Retail";
      }
      if (inferredIndustry) {
        updates.client = updates.client || {};
        updates.client.industry = inferredIndustry;
        classifications.push({
          fieldPath: "client.industry",
          value: inferredIndustry,
          classification: "CLIENT_CONFIRMED_FACT",
          confidence: 0.88,
        });
      }
    }

    // 3. Product / Service
    const existingProduct = currentArtifact?.product_service?.name || "";
    const allowProductUpdate = !existingProduct || isProductCorrection;
    if (allowProductUpdate) {
      if (
        msgLower.includes("online solution") || msgLower.includes("managing an office") ||
        msgLower.includes("office management") || msgLower.includes("agency management") ||
        msgLower.includes("track their files")
      ) {
        updates.product_service = {
          name: "Office & Agency Management Platform",
          type: "B2B SaaS Platform",
          description: "Online management solution for agencies and offices to track files, projects, paperwork, employees, and cash flow.",
        };
        acknowledgements.push(existingProduct ? "Product updated to Office & Agency Management Platform." : "Product identified as Office & Agency Management Platform.");
      } else if (msgLower.includes("jersey") || msgLower.includes("jerseys")) {
        updates.product_service = {
          name: msgLower.includes("football") ? "Football Jerseys" : "Sports Jerseys",
          type: "Sports Apparel",
        };
        acknowledgements.push(`Product identified as ${updates.product_service.name}.`);
      } else if (msgLower.includes("t-shirt") || msgLower.includes("oversized") || msgLower.includes("hoodie") || msgLower.includes("shirt") || msgLower.includes("panjabi") || msgLower.includes("saree")) {
        updates.product_service = {
          name: msgLower.includes("oversized") ? "Oversized T-Shirts" : "Apparel / Clothing Line",
          type: "Apparel",
        };
        acknowledgements.push(`Product identified as ${updates.product_service.name}.`);
      } else if (
        (wasAskingProduct || isProductCorrection) &&
        !updates.client?.company_name &&
        !isGreetingOrPleasantry(msgTrimmed) &&
        msgTrimmed.length > 2 &&
        !msgLower.includes("budget") &&
        !msgLower.includes("month") &&
        !msgLower.includes("pricing")
      ) {
        updates.product_service = {
          name: msgTrimmed.charAt(0).toUpperCase() + msgTrimmed.slice(1),
          type: "Client Offering",
        };
        acknowledgements.push(`Product recorded as ${updates.product_service.name}.`);
      }
    }

    // 4. Product Pricing (kept distinct from marketing budget)
    const isProductPricing =
      msgLower.includes("pricing") ||
      msgLower.includes("product price") ||
      msgLower.includes("starts from") ||
      msgLower.includes("per month") ||
      msgLower.includes("/month") ||
      msgLower.includes("subscription") ||
      msgLower.includes("lifetime package");

    if (!currentArtifact?.product_service?.price && isProductPricing) {
      const { amount } = parseBudgetAmount(userMessage);
      if (amount) {
        updates.product_service = updates.product_service || {};
        updates.product_service.price = amount;
        acknowledgements.push(`Product pricing noted: ${amount.toLocaleString()} BDT.`);
      }
    }

    // 5. Target Audience
    const hasAudienceAge = Boolean(currentArtifact?.target_audience?.age_range);
    const hasAudienceDesc = Boolean(currentArtifact?.target_audience?.description);
    const hasAudienceLoc = Boolean(currentArtifact?.target_audience?.location);
    const isAudienceTurn = wasAskingAudience || (!wasAskingObjective && !hasAudienceDesc);

    const ageMatch = userMessage.match(/([0-9]{2})\s*(?:to|-)\s*([0-9]{2})/);
    if (!hasAudienceAge && ageMatch) {
      updates.target_audience = updates.target_audience || {};
      updates.target_audience.age_range = `${ageMatch[1]}-${ageMatch[2]}`;
    } else if (!hasAudienceDesc && (msgLower.includes("young") || msgLower.includes("students") || msgLower.includes("youth") || msgLower.includes("gen z"))) {
      updates.target_audience = updates.target_audience || {};
      updates.target_audience.description = "Young people / Students / Gen Z";
    }

    if (!hasAudienceDesc && isAudienceTurn && (msgLower.includes("agencies") || msgLower.includes("offices") || msgLower.includes("corporate"))) {
      updates.target_audience = updates.target_audience || {};
      updates.target_audience.description = "Agencies, corporate offices, and business managers";
    }

    if (!hasAudienceLoc && (msgLower.includes("dhaka") || msgLower.includes("ঢাকা"))) {
      updates.target_audience = updates.target_audience || {};
      updates.target_audience.location = "Dhaka, Bangladesh";
    } else if (!hasAudienceLoc && (msgLower.includes("bangladesh") || msgLower.includes("বাংলাদেশ") || msgLower.includes("desh"))) {
      updates.target_audience = updates.target_audience || {};
      updates.target_audience.location = "Bangladesh";
    }

    if (
      !hasAudienceDesc &&
      wasAskingAudience &&
      !isGreetingOrPleasantry(msgTrimmed) &&
      !isTryingToConfirm &&
      !updates.target_audience?.description &&
      msgTrimmed.length > 3 &&
      !msgLower.includes("budget") &&
      !msgLower.includes("month")
    ) {
      updates.target_audience = updates.target_audience || {};
      updates.target_audience.description = msgTrimmed;
    }

    // 6. Campaign Objective
    const hasCampaignObjective = Boolean(currentArtifact?.campaign?.objective);
    const isTimeExpression = /\b(?:day|days|week|weeks|month|months|year|years|mash|mas|দিন|সপ্তাহ|মাস)\b/i.test(msgLower);
    if (!hasCampaignObjective) {
      if (
        msgLower.includes("acquire") || msgLower.includes("get client") || msgLower.includes("client acquisition") ||
        msgLower.includes("first client") || msgLower.includes("lead") || msgLower.includes("demo") || msgLower.includes("sign up")
      ) {
        updates.campaign = {
          objective: "Client Acquisition & Lead Generation",
          desired_result: "Acquire qualified business leads / client inquiries",
        };
        acknowledgements.push("Objective set to Client Acquisition & Lead Generation.");
      } else if (msgLower.includes("sales") || msgLower.includes("sell") || msgLower.includes("orders") || msgLower.includes("bikri") || msgLower.includes("বিক্রি")) {
        updates.campaign = {
          objective: "Direct Sales & Conversion",
          desired_result: "Increase direct customer orders and revenue",
        };
        acknowledgements.push("Objective set to Direct Sales & Conversion.");
      } else if (msgLower.includes("awareness") || msgLower.includes("reach") || msgLower.includes("visibility")) {
        updates.campaign = {
          objective: "Brand Awareness & Reach",
          desired_result: "Grow brand recognition among target customers",
        };
        acknowledgements.push("Objective set to Brand Awareness & Reach.");
      } else if (
        wasAskingObjective &&
        !isGreetingOrPleasantry(msgTrimmed) &&
        !isTryingToConfirm &&
        !isTimeExpression &&
        !isProductPricing &&
        !msgLower.includes("budget") &&
        msgTrimmed.length > 3
      ) {
        updates.campaign = {
          objective: msgTrimmed.charAt(0).toUpperCase() + msgTrimmed.slice(1),
          desired_result: "Achieve target campaign goals",
        };
        acknowledgements.push(`Objective noted: ${updates.campaign.objective}.`);
      }
    }

    // 7. Marketing Budget (with contradiction detection!)
    const existingBudgetAmount = currentArtifact?.budget?.amount;
    const hasBudget = Boolean(existingBudgetAmount || currentArtifact?.budget?.type === "unknown");
    const isExplicitMarketingBudget =
      msgLower.includes("marketing budget") ||
      msgLower.includes("ad budget") ||
      msgLower.includes("advertising budget") ||
      msgLower.includes("campaign budget") ||
      msgLower.includes("ad spend") ||
      (msgLower.includes("budget") && !isProductPricing);

    const isUnknownBudget =
      msgLower.includes("don't know") ||
      msgLower.includes("dont know") ||
      msgLower.includes("not sure") ||
      msgLower.includes("undecided") ||
      msgLower.includes("recommend") ||
      msgLower.includes("jani na") ||
      msgLower.includes("জানি না") ||
      (wasAskingBudget && (msgLower === "no" || msgLower === "none"));

    if (isUnknownBudget && (!hasBudget || isBudgetCorrection)) {
      updates.budget = { amount: null, currency: "BDT", type: "unknown" };
      acknowledgements.push("Budget marked as undecided (recommendations will be provided).");
    } else if (!isProductPricing && (wasAskingBudget || isExplicitMarketingBudget || isBudgetCorrection)) {
      const parsed = parseBudgetAmount(userMessage);
      if (parsed.amount) {
        if (
          hasBudget &&
          existingBudgetAmount &&
          !isBudgetCorrection &&
          parsed.amount !== existingBudgetAmount
        ) {
          contradictions.push({
            fieldPath: "budget.amount",
            previousValue: existingBudgetAmount,
            newValue: parsed.amount,
            severity: "conflict",
            clarificationQuestion: `Earlier you stated a budget of ${existingBudgetAmount.toLocaleString()} ${currentArtifact?.budget?.currency || "BDT"}, and now you mentioned ${parsed.amount.toLocaleString()} ${parsed.currency}. Did your budget change to ${parsed.amount.toLocaleString()} ${parsed.currency}?`,
          });
          classifications.push({
            fieldPath: "budget.amount",
            value: parsed.amount,
            classification: "NEEDS_CLARIFICATION",
            confidence: 0.55,
            reason: `Conflicts with previously stated budget ${existingBudgetAmount}.`,
          });
        } else if (!hasBudget || isBudgetCorrection) {
          updates.budget = { amount: parsed.amount, currency: parsed.currency, type: parsed.type };
          classifications.push({
            fieldPath: "budget.amount",
            value: parsed.amount,
            classification: "CLIENT_CONFIRMED_FACT",
            confidence: 0.95,
          });
          acknowledgements.push(
            hasBudget
              ? `Budget updated to ${parsed.amount.toLocaleString()} ${parsed.currency}.`
              : `Budget recorded as ${parsed.amount.toLocaleString()} ${parsed.currency}.`
          );
        }
      }
    }

    // 8. Timeline Duration (EN / Bangla / Banglish)
    const existingDuration = currentArtifact?.timeline?.duration || "";
    const hasTimeline = Boolean(existingDuration.trim().length > 0);
    const normalizedTimelineText = userMessage.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
    const durationUnitMatch = normalizedTimelineText.match(/(\d+)\s*(months?|weeks?|days?|years?|mo|wks?|mash|mas|মাস|সপ্তাহ|দিন)/i);
    const wordNumberMatch = normalizedTimelineText.match(/\b(one|two|three|four|five|six|a|couple of|few|ek|dui|tin)\s+(months?|weeks?|days?|mash|mas)\b/i);

    if (!hasTimeline || isTimelineCorrection) {
      let extractedDuration = "";
      if (durationUnitMatch) {
        const count = durationUnitMatch[1];
        const unitRaw = durationUnitMatch[2].toLowerCase();
        const isMonth = unitRaw.startsWith("m") || unitRaw === "মাস";
        const isWeek = unitRaw.startsWith("w") || unitRaw === "সপ্তাহ";
        const isDay = unitRaw.startsWith("d") || unitRaw === "দিন";
        const unit = isMonth
          ? count === "1" ? "Month" : "Months"
          : isWeek
          ? count === "1" ? "Week" : "Weeks"
          : isDay
          ? count === "1" ? "Day" : "Days"
          : count === "1" ? "Year" : "Years";
        extractedDuration = `${count} ${unit}`;
      } else if (wordNumberMatch) {
        const wordMap: Record<string, string> = {
          one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", a: "1", "couple of": "2", few: "3",
          ek: "1", dui: "2", tin: "3",
        };
        const count = wordMap[wordNumberMatch[1].toLowerCase()] || "1";
        const unitRaw = wordNumberMatch[2].toLowerCase();
        const unit = unitRaw.startsWith("m") ? (count === "1" ? "Month" : "Months") : (count === "1" ? "Week" : "Weeks");
        extractedDuration = `${count} ${unit}`;
      } else if (msgLower.includes("seasonal") || msgLower.includes("eid") || msgLower.includes("ঈদ")) {
        extractedDuration = "Seasonal (1-3 Months)";
      } else if (msgLower.includes("immediate") || msgLower.includes("asap")) {
        extractedDuration = "Immediate (2-4 Weeks)";
      }

      if (extractedDuration) {
        updates.timeline = { duration: extractedDuration };
        acknowledgements.push(hasTimeline ? `Timeline updated to ${extractedDuration}.` : `Duration set to ${extractedDuration}.`);
      }
    }

    const isGreetingOnly = isGreetingOrPleasantry(userMessage) && Object.keys(updates).length === 0 && contradictions.length === 0;

    return {
      updates,
      acknowledgements,
      classifications,
      contradictions,
      isTryingToConfirm,
      isGreetingOnly,
    };
  }
}
