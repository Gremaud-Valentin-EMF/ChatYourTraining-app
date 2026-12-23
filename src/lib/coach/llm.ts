/** Client unique OpenAI / Gemini (point d'accès compatible OpenAI). */
import OpenAI from "openai";

export class LLMConfigError extends Error {}

export interface LLM {
  client: OpenAI;
  provider: "openai" | "gemini";
  model: string;
}

export function getLLM(): LLM {
  const wanted = process.env.AI_PROVIDER?.toLowerCase();
  const provider =
    wanted === "gemini" || wanted === "openai"
      ? wanted
      : process.env.GOOGLE_GEMINI_API_KEY
        ? "gemini"
        : "openai";
  const apiKey =
    provider === "gemini" ? process.env.GOOGLE_GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  if (!apiKey) throw new LLMConfigError(`Clé API absente pour ${provider}`);
  return {
    provider,
    model:
      provider === "gemini"
        ? process.env.GOOGLE_GEMINI_MODEL || "gemini-helium"
        : process.env.OPENAI_CHAT_MODEL || "gpt-4o",
    client: new OpenAI({
      apiKey,
      maxRetries: 1,
      ...(provider === "gemini"
        ? { baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/" }
        : {}),
    }),
  };
}

/** Réglages communs. La réflexion du modèle est comprise dans le budget de sortie. */
export function llmOptions(llm: LLM, maxTokens?: number) {
  const budget = maxTokens ?? (Number(process.env.COACH_MAX_OUTPUT_TOKENS) || 16_000);
  if (llm.provider === "openai") return { max_completion_tokens: budget };
  const effort = process.env.GOOGLE_GEMINI_REASONING_EFFORT || "medium";
  return {
    max_tokens: budget,
    ...(effort === "off" ? {} : { reasoning_effort: effort as "low" | "medium" | "high" }),
  };
}

export async function completeJson(prompt: string, signal?: AbortSignal): Promise<unknown> {
  const llm = getLLM();
  const response = await llm.client.chat.completions.create(
    {
      model: llm.model,
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      ...llmOptions(llm, 8000),
    },
    { signal }
  );
  return JSON.parse(response.choices[0]?.message?.content || "{}");
}
