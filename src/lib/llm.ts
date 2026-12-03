// Shared Groq chat call with model fallback. Groq limits tokens per minute
// separately for each model, so when the main model is rate limited, too busy
// or retired, the same request usually works on a second model.
//
// Both the review (groq.ts) and the suggested fix (fix.ts) use this helper.

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 25_000;

// Main model first, backup after it. Override on the server with the
// GROQ_MODELS environment variable, e.g. GROQ_MODELS="model-a,model-b".
export const DEFAULT_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];

export function getModels(env: string | undefined = process.env.GROQ_MODELS): string[] {
  const list = (env ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return list.length > 0 ? list : DEFAULT_MODELS;
}

/**
 * Decides whether a failed request is worth retrying on another model.
 * Yes: timeouts, "too large", rate limits, server errors, and a model that
 * is missing or retired. No: a bad API key or a malformed request, which
 * would fail the same way on every model.
 */
export function shouldFallback(status: number, body = ""): boolean {
  if ([404, 408, 413, 429].includes(status) || status >= 500) return true;
  if (status === 400 && /decommission|deprecat|not found|does not exist/i.test(body)) return true;
  return false;
}

export interface ChatOptions {
  system: string;
  user: string;
  maxTokens: number;
}

export interface Completion<T> {
  value: T;
  model: string; // the model that produced the answer
  attempts: number; // 1 means the main model worked
}

class FatalError extends Error {}

/**
 * Sends the prompt to each model in turn until one returns an answer that
 * `parse` accepts. A parse error counts as a failure, because a smaller model
 * sometimes answers with broken JSON. `models` is injectable for tests.
 */
export async function completeWithFallback<T>(
  opts: ChatOptions,
  parse: (raw: string) => T,
  models: string[] = getModels()
): Promise<Completion<T>> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not set. Add it to your .env file.");
  }

  let lastError: Error = new Error("No AI model is configured.");

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      const response = await fetch(GROQ_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        // A model that hangs counts as a failure, so the backup gets its turn.
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: JSON.stringify({
          model,
          max_tokens: opts.maxTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: opts.system },
            { role: "user", content: opts.user },
          ],
        }),
      });

      if (!response.ok) {
        const body = await response.text();
        const err = new Error(`Groq API error (${response.status}): ${body}`);
        if (!shouldFallback(response.status, body)) throw new FatalError(err.message);
        throw err;
      }

      const data = await response.json();
      const raw: string = data?.choices?.[0]?.message?.content ?? "{}";
      return { value: parse(raw), model, attempts: i + 1 };
    } catch (err) {
      if (err instanceof FatalError) throw new Error(err.message);
      lastError = err instanceof Error ? err : new Error(String(err));
      if (i < models.length - 1) {
        console.warn(`AI model ${model} failed (${lastError.message.slice(0, 120)}); trying ${models[i + 1]}.`);
      }
    }
  }

  throw new Error(
    models.length > 1
      ? `All AI models failed. Last error: ${lastError.message}`
      : lastError.message
  );
}
