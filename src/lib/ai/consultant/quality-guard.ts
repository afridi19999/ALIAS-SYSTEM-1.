import { ClientLanguage } from "./types";
import { Artifact1SchemaEnforcer, SchemaEnforcementResult } from "./schema-enforcer";

export interface QualityGuardResult {
  passed: boolean;
  reasons: string[];
  enforcement: SchemaEnforcementResult;
}

const BENGALI_SCRIPT_REGEX = /[\u0980-\u09FF]/;
const ARABIC_URDU_SCRIPT_REGEX = /[\u0600-\u06FF]/;
const DEVANAGARI_SCRIPT_REGEX = /[\u0900-\u097F]/;

/**
 * Validates LLM turn output for:
 * 1. Language adherence (no Bangla/Urdu/Hindi drift on English, no Urdu/Hindi on Bangla/Banglish)
 * 2. Canonical Artifact-1 schema compliance and conflict-free normalization
 */
export class ConsultantQualityGuard {
  static validateLanguage(
    aiMessage: string,
    expectedLanguage: ClientLanguage,
    options?: { strictBanglish?: boolean }
  ): { ok: boolean; reason?: string } {
    const msg = (aiMessage || "").trim();
    if (!msg) {
      return { ok: false, reason: "Empty ai_message" };
    }

    // Never allow Urdu/Arabic or Devanagari/Hindi script in any supported language
    if (ARABIC_URDU_SCRIPT_REGEX.test(msg)) {
      return { ok: false, reason: "Unexpected Arabic/Urdu script detected in response" };
    }
    if (DEVANAGARI_SCRIPT_REGEX.test(msg)) {
      return { ok: false, reason: "Unexpected Devanagari/Hindi script detected in response" };
    }

    if (expectedLanguage === "en") {
      if (BENGALI_SCRIPT_REGEX.test(msg)) {
        return { ok: false, reason: "Expected English response, but Bengali script was returned" };
      }
    } else if (expectedLanguage === "bn") {
      if (!BENGALI_SCRIPT_REGEX.test(msg)) {
        return { ok: false, reason: "Expected Bangla script response, but no Bengali characters were returned" };
      }
    } else if (expectedLanguage === "banglish" && options?.strictBanglish) {
      if (BENGALI_SCRIPT_REGEX.test(msg)) {
        return { ok: false, reason: "Expected Banglish (Romanized Bengali) response, but Bengali script was returned" };
      }
    }

    return { ok: true };
  }

  static validateTurn(params: {
    aiMessage: string;
    expectedLanguage: ClientLanguage;
    extractedUpdates: Record<string, any> | undefined;
    currentArtifact?: any;
    contradictions?: any[];
    strictBanglish?: boolean;
  }): QualityGuardResult {
    const reasons: string[] = [];

    const langCheck = this.validateLanguage(params.aiMessage, params.expectedLanguage, {
      strictBanglish: params.strictBanglish,
    });
    if (!langCheck.ok && langCheck.reason) {
      reasons.push(langCheck.reason);
    }

    const enforcement = Artifact1SchemaEnforcer.enforceAndNormalize(
      params.extractedUpdates,
      params.currentArtifact,
      params.contradictions || []
    );

    if (enforcement.hasConflict && enforcement.conflictReason) {
      reasons.push(enforcement.conflictReason);
    }

    return {
      passed: reasons.length === 0,
      reasons,
      enforcement,
    };
  }
}
