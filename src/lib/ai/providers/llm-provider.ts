import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";

export type SupportedLLMProvider = "gemini" | "openai" | "anthropic";

export interface LLMMessage {
  role: "user" | "model" | "system";
  content: string;
}

export interface LLMGenerateOptions {
  systemInstruction: string;
  messages: LLMMessage[];
  temperature?: number;
  timeoutMs?: number;
  responseMimeType?: "application/json" | "text/plain";
  thinkingBudget?: number;
}

export interface LLMProviderResult {
  text: string;
  provider: SupportedLLMProvider;
  model: string;
}

export interface LLMUsageStats {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

export class AiUnavailableError extends Error {
  statusCode: number;
  code: string;
  constructor(message = "AI service is currently unavailable", cause?: any) {
    super(message);
    this.name = "AiUnavailableError";
    this.statusCode = 503;
    this.code = "AI_UNAVAILABLE";
    if (cause) this.cause = cause;
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMsg: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      const err: any = new Error(timeoutMsg);
      err.status = 503;
      err.code = "ETIMEDOUT";
      reject(err);
    }, ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export function isTransientProviderError(err: any): boolean {
  if (!err) return false;
  const status = Number(err.status || err.statusCode || err.code);
  const msg = String(err.message || "");
  if (status === 400 || msg.includes("400") || msg.includes("INVALID_ARGUMENT")) {
    return false;
  }
  if (status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota")) {
    return false;
  }
  if (status === 503) return true;
  if (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("timed out") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("JSON") ||
    err instanceof SyntaxError
  ) {
    return true;
  }
  return false;
}

export function robustParseJson(text: string): any {
  if (!text) return {};
  let cleaned = text.trim();
  if (cleaned.startsWith("```json")) {
    cleaned = cleaned.replace(/^```json\s*/i, "").replace(/\s*```$/, "");
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```\s*/, "").replace(/\s*```$/, "");
  }

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1);
  }

  cleaned = cleaned.replace(/([\[,])\s*[-*•]\s*/g, "$1 ");
  cleaned = cleaned.replace(/,\s*([\]}])/g, "$1");

  try {
    return JSON.parse(cleaned);
  } catch (initialErr: any) {
    try {
      const sanitized = cleaned
        .replace(/[\u0000-\u001F]+/g, (m) => (m === "\n" ? "\\n" : m === "\r" ? "\\r" : m === "\t" ? "\\t" : ""))
        .replace(/([\[,])\s*[-*•]\s*/g, "$1 ")
        .replace(/,\s*([\]}])/g, "$1");
      return JSON.parse(sanitized);
    } catch {
      throw new SyntaxError(`Failed to parse JSON response from LLM: ${initialErr.message}`);
    }
  }
}

/**
 * Incrementally extracts the partial string value of `"ai_message": "..."`
 * from an incomplete JSON stream buffer without waiting for the closing brace.
 */
export function extractPartialAiMessage(buffer: string): string {
  const keyMatch = buffer.match(/"ai_message"\s*:\s*"/);
  if (!keyMatch || keyMatch.index === undefined) return "";
  let i = keyMatch.index + keyMatch[0].length;
  let out = "";
  while (i < buffer.length) {
    const ch = buffer[i];
    if (ch === "\\") {
      if (i + 1 >= buffer.length) break; // incomplete escape at chunk boundary
      const next = buffer[i + 1];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === '"' || next === "\\" || next === "/") out += next;
      else if (next === "u" && i + 5 < buffer.length) {
        const hex = buffer.slice(i + 2, i + 6);
        const code = parseInt(hex, 16);
        if (!Number.isNaN(code)) out += String.fromCharCode(code);
        i += 4;
      } else {
        out += next;
      }
      i += 2;
      continue;
    }
    if (ch === '"') break; // reached end of ai_message string
    out += ch;
    i++;
  }
  return out;
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 0);
}

export function isOpenAiConfigured(): boolean {
  const key = process.env.OPENAI_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes("dummy"));
}

function buildGeminiConfig(options: LLMGenerateOptions, model: string): Record<string, any> {
  const cfg: Record<string, any> = {
    systemInstruction: options.systemInstruction,
    responseMimeType: options.responseMimeType || "application/json",
    temperature: options.temperature ?? 0.3,
  };

  // Disable hidden thinking tokens for low-latency Flash conversational intake
  // unless explicitly overridden via options.thinkingBudget or GEMINI_THINKING_BUDGET.
  const envBudget = process.env.GEMINI_THINKING_BUDGET;
  const budget =
    options.thinkingBudget !== undefined
      ? options.thinkingBudget
      : envBudget !== undefined && envBudget !== ""
      ? Number(envBudget)
      : 0;

  if (!Number.isNaN(budget) && model.includes("flash") && !model.includes("lite")) {
    cfg.thinkingConfig = { thinkingBudget: budget };
  }

  return cfg;
}

/**
 * Configurable multi-provider LLM client.
 * Defaults to Google Gemini (with 503 retries, thinkingBudget=0 for fast intake,
 * and streaming support), while supporting OpenAI and future providers via env config.
 */
export class ConfigurableLLMProvider {
  static async generateJson<T>(
    options: LLMGenerateOptions,
    validateFn: (parsed: any) => { success: boolean; data?: T; error?: any }
  ): Promise<{ data: T; provider: SupportedLLMProvider; model: string; usage?: LLMUsageStats } | null> {
    const preferredProvider = (process.env.AI_PROVIDER || "gemini").toLowerCase() as SupportedLLMProvider;
    const allowOpenAiFallback = process.env.ENABLE_OPENAI_FALLBACK === "true";

    if ((preferredProvider === "gemini" || !isOpenAiConfigured()) && isGeminiConfigured()) {
      const geminiResult = await this.tryGemini(options, validateFn);
      if (geminiResult) return geminiResult;
    }

    if ((preferredProvider === "openai" || allowOpenAiFallback) && isOpenAiConfigured()) {
      const openaiResult = await this.tryOpenAi(options, validateFn);
      if (openaiResult) return openaiResult;
    }

    return null;
  }

  /**
   * Streams Gemini output incrementally, calling onPartialMessage whenever the
   * `"ai_message"` field grows, then validates and returns the complete structured JSON.
   * Falls back to non-streaming generateJson if the provider/mock does not expose generateContentStream.
   */
  static async generateJsonStream<T>(
    options: LLMGenerateOptions,
    validateFn: (parsed: any) => { success: boolean; data?: T; error?: any },
    onPartialMessage?: (partialText: string, delta: string) => void
  ): Promise<{ data: T; provider: SupportedLLMProvider; model: string; usage?: LLMUsageStats; ttftMs?: number } | null> {
    if (!isGeminiConfigured()) {
      return this.generateJson(options, validateFn);
    }

    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const fallbackModel = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash";
    const timeoutMs = options.timeoutMs ?? 18000;

    const contents: { role: string; parts: { text: string }[] }[] = options.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    while (contents.length > 0 && contents[0].role === "model") {
      contents.shift();
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    if (typeof (ai.models as any).generateContentStream !== "function") {
      return this.generateJson(options, validateFn);
    }

    for (const modelToUse of [primaryModel, fallbackModel].filter(Boolean)) {
      const tStart = Date.now();
      let ttftMs: number | undefined;
      try {
        const stream = await withTimeout(
          (ai.models as any).generateContentStream({
            model: modelToUse,
            contents,
            config: buildGeminiConfig(options, modelToUse),
          }),
          timeoutMs,
          `Gemini stream to ${modelToUse} timed out after ${Math.round(timeoutMs / 1000)}s`
        );

        let fullText = "";
        let lastEmittedMsg = "";
        let usage: LLMUsageStats | undefined;

        for await (const chunk of stream as AsyncIterable<any>) {
          const textPart = chunk?.text || "";
          if (textPart) {
            if (ttftMs === undefined) ttftMs = Date.now() - tStart;
            fullText += textPart;
            if (onPartialMessage) {
              const partial = extractPartialAiMessage(fullText);
              if (partial.length > lastEmittedMsg.length) {
                const delta = partial.slice(lastEmittedMsg.length);
                lastEmittedMsg = partial;
                onPartialMessage(partial, delta);
              }
            }
          }
          if (chunk?.usageMetadata) {
            usage = {
              promptTokenCount: chunk.usageMetadata.promptTokenCount,
              candidatesTokenCount: chunk.usageMetadata.candidatesTokenCount,
              thoughtsTokenCount: chunk.usageMetadata.thoughtsTokenCount,
              totalTokenCount: chunk.usageMetadata.totalTokenCount,
            };
          }
        }

        const parsed = robustParseJson(fullText || "{}");
        const validated = validateFn(parsed);
        if (validated.success && validated.data) {
          return { data: validated.data, provider: "gemini", model: modelToUse, usage, ttftMs };
        }
      } catch (err: any) {
        console.warn(`[ConversationAgent] Stream error on ${modelToUse}:`, err.message || err);
      }
    }

    return null;
  }

  private static async tryGemini<T>(
    options: LLMGenerateOptions,
    validateFn: (parsed: any) => { success: boolean; data?: T; error?: any }
  ): Promise<{ data: T; provider: "gemini"; model: string; usage?: LLMUsageStats } | null> {
    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const fallbackModel = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash";
    const timeoutMs = options.timeoutMs ?? 18000;
    const delays = [1000, 2000];

    const contents: { role: string; parts: { text: string }[] }[] = options.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    while (contents.length > 0 && contents[0].role === "model") {
      contents.shift();
    }

    let primaryFailed = false;
    for (let attempt = 0; attempt <= 2; attempt++) {
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        const response: any = await withTimeout(
          ai.models.generateContent({
            model: primaryModel,
            contents,
            config: buildGeminiConfig(options, primaryModel),
          }),
          timeoutMs,
          `Gemini request to ${primaryModel} timed out after ${Math.round(timeoutMs / 1000)}s`
        );

        const parsed = robustParseJson(response.text || "{}");
        const validated = validateFn(parsed);
        if (validated.success && validated.data) {
          console.log(`[ConversationAgent] Answered with model: ${primaryModel}`);
          return {
            data: validated.data,
            provider: "gemini",
            model: primaryModel,
            usage: response.usageMetadata,
          };
        }
        console.error(
          `[ConversationAgent] Provider: Google Gemini, Model: ${primaryModel}, Error: Schema Validation Failed`,
          validated.error?.issues
        );
        primaryFailed = true;
        break;
      } catch (err: any) {
        console.error(
          `[ConversationAgent] Provider: Google Gemini, Model: ${primaryModel}, Error:`,
          err.status || err.statusCode || err.code || "",
          err.message || err
        );

        if (isTransientProviderError(err) && attempt < 2) {
          const delay = delays[attempt];
          console.warn(
            `[ConversationAgent] Transient Gemini error (${err.status || err.statusCode || err.code || 503}). Retrying in ${delay}ms (attempt ${attempt + 1}/2)...`
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        primaryFailed = true;
        break;
      }
    }

    if (primaryFailed && fallbackModel) {
      try {
        console.warn(`[ConversationAgent] Primary model (${primaryModel}) failed. Trying fallback model: ${fallbackModel}`);
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        const response: any = await withTimeout(
          ai.models.generateContent({
            model: fallbackModel,
            contents,
            config: buildGeminiConfig(options, fallbackModel),
          }),
          timeoutMs,
          `Gemini request to fallback model ${fallbackModel} timed out after ${Math.round(timeoutMs / 1000)}s`
        );

        const parsed = robustParseJson(response.text || "{}");
        const validated = validateFn(parsed);
        if (validated.success && validated.data) {
          console.log(`[ConversationAgent] Answered with model: ${fallbackModel}`);
          return {
            data: validated.data,
            provider: "gemini",
            model: fallbackModel,
            usage: response.usageMetadata,
          };
        }
        console.error(
          `[ConversationAgent] Provider: Google Gemini (Fallback), Model: ${fallbackModel}, Error: Schema Validation Failed`,
          validated.error?.issues
        );
      } catch (err: any) {
        console.error(
          `[ConversationAgent] Provider: Google Gemini (Fallback), Model: ${fallbackModel}, Error:`,
          err.status || err.statusCode || err.code || "",
          err.message || err
        );
      }
    }

    return null;
  }

  private static async tryOpenAi<T>(
    options: LLMGenerateOptions,
    validateFn: (parsed: any) => { success: boolean; data?: T; error?: any }
  ): Promise<{ data: T; provider: "openai"; model: string } | null> {
    const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
    try {
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      const apiMessages: any[] = options.messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "model" ? "assistant" : "user",
          content: m.content,
        }));

      const completion = await openai.chat.completions.create({
        model,
        messages: [{ role: "system", content: options.systemInstruction }, ...apiMessages],
        response_format: { type: "json_object" },
        temperature: options.temperature ?? 0.3,
      });

      const parsed = robustParseJson(completion.choices[0]?.message?.content || "{}");
      const validated = validateFn(parsed);
      if (validated.success && validated.data) {
        return { data: validated.data, provider: "openai", model };
      }
      console.error(
        `[ConversationAgent] Provider: OpenAI, Model: ${model}, Error: Schema Validation Failed`,
        validated.error?.issues
      );
    } catch (err: any) {
      console.error(
        `[ConversationAgent] Provider: OpenAI, Model: ${model}, Error:`,
        err.status || err.statusCode || err.code || "",
        err.message || err
      );
    }
    return null;
  }
}
