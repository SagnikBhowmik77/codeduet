import { HttpError } from './errors.ts';

// Google Gemini (free tier from aistudio.google.com) through the generateContent REST endpoint,
// asking for JSON that matches a schema. Models are tried in order: a busy, rate-limited or missing
// model hands over to the next one. Used by the AI recap and the AI help in the room (step 9E).

export type GeminiConfig = {
  apiKey: string;
  baseUrl: string;
  models: string[];
  timeoutMs: number;
};

export type JsonResult = { data: unknown; model: string };

export interface AiClient {
  configured(): boolean;
  // system: instructions; prompt: the material; schema: JSON Schema of the answer.
  generateJson(input: { system: string; prompt: string; schema: object }): Promise<JsonResult>;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// What went wrong, as the API answers it (the key never appears in these messages).
const aiError = (status: number, code: string, message: string) => new HttpError(status, code, message);

export function createGemini(config: GeminiConfig, fetchImpl: FetchLike = (u, i) => fetch(u, i)): AiClient {
  async function once(model: string, input: { system: string; prompt: string; schema: object }) {
    let res: Response;
    try {
      res = await fetchImpl(`${config.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: input.system }] },
          contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: input.schema,
            temperature: 0.4,
            maxOutputTokens: 4096,
          },
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (err) {
      const timedOut = (err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError';
      throw aiError(503, timedOut ? 'ai_timeout' : 'ai_unavailable', timedOut ? 'The AI took too long to answer' : 'Could not reach the AI');
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (res.status === 429) throw aiError(429, 'ai_rate_limited', 'The free AI quota is used up for now; try again later');
      if (res.status === 401 || res.status === 403) throw aiError(503, 'ai_key_invalid', 'The AI key was refused');
      if (res.status === 404) throw aiError(503, 'ai_model_unavailable', `The AI model ${model} is not available`);
      if (res.status >= 500) throw aiError(503, 'ai_unavailable', 'The AI is busy right now; try again in a minute');
      throw aiError(502, 'ai_failed', `The AI refused the request (${res.status}) ${detail.slice(0, 200)}`);
    }
    const body = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    if (body.promptFeedback?.blockReason) throw aiError(502, 'ai_blocked', 'The AI would not answer this');
    const parts = body.candidates?.[0]?.content?.parts ?? [];
    const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw aiError(502, 'ai_bad_answer', 'The AI answer could not be read');
    }
  }

  return {
    configured: () => Boolean(config.apiKey),
    async generateJson(input) {
      if (!config.apiKey) throw aiError(503, 'ai_not_configured', 'AI is not set up on this server (GEMINI_API_KEY)');
      let first: HttpError | null = null;
      for (const model of config.models) {
        try {
          return { data: await once(model, input), model };
        } catch (err) {
          const e = err as HttpError;
          first ??= e;
          // Worth trying another model: busy, out of quota, missing, or slow.
          if (!['ai_unavailable', 'ai_rate_limited', 'ai_model_unavailable', 'ai_timeout'].includes(e.code)) throw e;
          console.warn(`AI: ${e.code} on ${model}`);
        }
      }
      throw first ?? aiError(503, 'ai_not_configured', 'No AI model is set (GEMINI_MODELS)');
    },
  };
}
