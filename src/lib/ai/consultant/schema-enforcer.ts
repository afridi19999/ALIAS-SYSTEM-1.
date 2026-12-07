import { parseBudgetAmount } from "./fact-extractor";

export interface SchemaEnforcementResult {
  normalizedUpdates: Record<string, any>;
  rejectedKeys: string[];
  normalizedAliases: string[];
  hasConflict: boolean;
  conflictReason?: string;
}

const CANONICAL_FIELDS: Record<string, Set<string>> = {
  client: new Set([
    "name",
    "company_name",
    "industry",
    "website",
    "business_description",
    "brand_personality",
    "competitor_references",
    "usp",
    "operating_history",
  ]),
  product_service: new Set([
    "name",
    "type",
    "description",
    "price",
    "price_range",
    "offer",
    "pain_point_solved",
  ]),
  campaign: new Set([
    "name",
    "objective",
    "campaign_type",
    "desired_result",
    "theme",
    "ad_structure",
    "channels",
  ]),
  target_audience: new Set([
    "age_range",
    "gender",
    "location",
    "description",
    "pain_points",
  ]),
  budget: new Set(["amount", "currency", "type"]),
  timeline: new Set(["start_date", "end_date", "duration"]),
  brand_preferences: new Set([
    "tone",
    "language",
    "visual_preference",
    "colors",
    "do",
    "dont",
  ]),
  assets: new Set(["logo", "images", "videos", "documents", "links", "readiness"]),
  offers: new Set(["primary_offer", "secondary_offer", "status"]),
  operations: new Set([
    "response_time",
    "team_size",
    "auto_reply_needed",
    "delivery_partner",
    "cod_available",
    "exchange_policy",
  ]),
};

const TOP_LEVEL_RECORD_KEYS = new Set([
  "confirmed_facts",
  "ai_recommendations",
  "assumptions",
]);

const VALID_BUDGET_TYPES = new Set([
  "exact",
  "approximate",
  "range",
  "unknown",
  "unspecified",
]);

/**
 * Deterministic canonical Artifact-1 schema enforcer.
 * Normalizes known LLM alias keys, validates numeric budgets,
 * strips unknown/invented keys, and detects conflicting mappings.
 */
export class Artifact1SchemaEnforcer {
  static enforceAndNormalize(
    rawUpdates: Record<string, any> | undefined,
    currentArtifact: any = {},
    contradictions: any[] = []
  ): SchemaEnforcementResult {
    const input = rawUpdates && typeof rawUpdates === "object" ? { ...rawUpdates } : {};
    const out: Record<string, any> = {};
    const rejectedKeys: string[] = [];
    const normalizedAliases: string[] = [];

    const ensureSection = (sec: string) => {
      if (!out[sec] || typeof out[sec] !== "object") out[sec] = {};
      return out[sec];
    };

    const setField = (sec: string, key: string, val: any, aliasFrom?: string): boolean => {
      if (val === "" || val === null || val === undefined) return true;
      if (Array.isArray(val) && val.length === 0) return true;
      const sectionObj = ensureSection(sec);
      if (sectionObj[key] !== undefined && sectionObj[key] !== val) {
        // Conflict between canonical key and alias in the same turn
        return false;
      }
      sectionObj[key] = val;
      if (aliasFrom) normalizedAliases.push(`${aliasFrom} -> ${sec}.${key}`);
      return true;
    };

    // 1. Top-level alias: client_confirmed_facts -> confirmed_facts
    if (input.client_confirmed_facts && typeof input.client_confirmed_facts === "object") {
      out.confirmed_facts = {
        ...(input.confirmed_facts || {}),
        ...input.client_confirmed_facts,
      };
      normalizedAliases.push("client_confirmed_facts -> confirmed_facts");
      delete input.client_confirmed_facts;
    }

    // 2. Process each top-level key
    for (const [topKey, topVal] of Object.entries(input)) {
      if (topKey === "missing_information") {
        if (Array.isArray(topVal)) out.missing_information = topVal;
        continue;
      }

      if (TOP_LEVEL_RECORD_KEYS.has(topKey)) {
        if (topVal && typeof topVal === "object" && !Array.isArray(topVal)) {
          out[topKey] = { ...(out[topKey] || {}), ...topVal };
        }
        continue;
      }

      if (!CANONICAL_FIELDS[topKey]) {
        rejectedKeys.push(topKey);
        continue;
      }

      if (!topVal || typeof topVal !== "object" || Array.isArray(topVal)) {
        rejectedKeys.push(topKey);
        continue;
      }

      for (const [rawKey, rawValue] of Object.entries(topVal)) {
        if (rawValue === "" || rawValue === null || rawValue === undefined) continue;
        if (Array.isArray(rawValue) && rawValue.length === 0) continue;

        // Cross-section & intra-section alias normalization
        if (topKey === "client") {
          if (
            rawKey === "company_brand_name" ||
            rawKey === "brand_name" ||
            rawKey === "company" ||
            rawKey === "brand"
          ) {
            if (!setField("client", "company_name", rawValue, `client.${rawKey}`)) {
              return { normalizedUpdates: {}, rejectedKeys, normalizedAliases, hasConflict: true, conflictReason: `Conflicting company_name values in client.${rawKey}` };
            }
            continue;
          }
        }

        if (topKey === "product_service") {
          if (
            rawKey === "product_or_service_name" ||
            rawKey === "product_name" ||
            rawKey === "service_name"
          ) {
            if (!setField("product_service", "name", rawValue, `product_service.${rawKey}`)) {
              return { normalizedUpdates: {}, rejectedKeys, normalizedAliases, hasConflict: true, conflictReason: `Conflicting product_service.name values` };
            }
            continue;
          }
          if (rawKey === "category") {
            setField("product_service", "type", rawValue, "product_service.category");
            continue;
          }
        }

        if (topKey === "campaign") {
          if (rawKey === "campaign_objective" || rawKey === "primary_objective") {
            setField("campaign", "objective", rawValue, `campaign.${rawKey}`);
            continue;
          }
          if (rawKey === "duration" || rawKey === "timeline") {
            setField("timeline", "duration", rawValue, `campaign.${rawKey}`);
            continue;
          }
        }

        if (topKey === "target_audience") {
          if (rawKey === "age") {
            setField("target_audience", "age_range", rawValue, "target_audience.age");
            continue;
          }
          if (rawKey === "target_audience" || rawKey === "audience") {
            setField("target_audience", "description", rawValue, `target_audience.${rawKey}`);
            continue;
          }
        }

        if (topKey === "budget") {
          if (rawKey === "total_budget" || rawKey === "budget_amount" || rawKey === "amount") {
            let numericAmount: number | null = null;
            if (typeof rawValue === "number" && Number.isFinite(rawValue) && rawValue > 0) {
              numericAmount = rawValue;
            } else if (typeof rawValue === "string") {
              const parsed = parseBudgetAmount(rawValue);
              numericAmount = parsed.amount;
              if (parsed.currency && !out.budget?.currency) {
                setField("budget", "currency", parsed.currency);
              }
            }
            if (numericAmount === null) {
              rejectedKeys.push(`budget.${rawKey}`);
              continue;
            }
            if (!setField("budget", "amount", numericAmount, rawKey !== "amount" ? `budget.${rawKey}` : undefined)) {
              return { normalizedUpdates: {}, rejectedKeys, normalizedAliases, hasConflict: true, conflictReason: "Conflicting budget.amount values" };
            }
            continue;
          }
          if (rawKey === "budget_type") {
            const normType = String(rawValue).toLowerCase();
            setField(
              "budget",
              "type",
              VALID_BUDGET_TYPES.has(normType) ? normType : "unspecified",
              "budget.budget_type"
            );
            continue;
          }
          if (rawKey === "type") {
            const normType = String(rawValue).toLowerCase();
            setField("budget", "type", VALID_BUDGET_TYPES.has(normType) ? normType : "unspecified");
            continue;
          }
        }

        if (topKey === "timeline" && rawKey === "target_duration") {
          setField("timeline", "duration", rawValue, "timeline.target_duration");
          continue;
        }

        // Canonical check
        if (CANONICAL_FIELDS[topKey].has(rawKey)) {
          // Validate numeric product_service.price if string
          if (topKey === "product_service" && rawKey === "price" && typeof rawValue === "string") {
            const parsed = parseBudgetAmount(rawValue);
            if (parsed.amount !== null) {
              setField("product_service", "price", parsed.amount);
            } else {
              setField("product_service", "price_range", rawValue);
            }
            continue;
          }
          setField(topKey, rawKey, rawValue);
        } else {
          rejectedKeys.push(`${topKey}.${rawKey}`);
        }
      }
    }

    // Never allow contradictions flagged by FactExtractor to be silently overwritten
    for (const conflict of contradictions) {
      const [sec, key] = String(conflict.fieldPath || "").split(".");
      if (out[sec] && out[sec][key] !== undefined) {
        delete out[sec][key];
        if (Object.keys(out[sec]).length === 0) delete out[sec];
      }
    }

    // Ensure offers suggested by AI stay marked as "suggested" unless client already approved
    if (out.offers && currentArtifact?.offers?.status !== "client_approved") {
      out.offers.status = out.offers.status || "suggested";
    }

    // Remove empty sections
    for (const sec of Object.keys(out)) {
      if (
        out[sec] &&
        typeof out[sec] === "object" &&
        !Array.isArray(out[sec]) &&
        Object.keys(out[sec]).length === 0 &&
        !TOP_LEVEL_RECORD_KEYS.has(sec)
      ) {
        delete out[sec];
      }
    }

    return {
      normalizedUpdates: out,
      rejectedKeys,
      normalizedAliases,
      hasConflict: false,
    };
  }
}
