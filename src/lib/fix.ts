// "Suggested fix": asks the model to rewrite the reviewed code so that the
// reported issues are fixed. Called on demand from POST /api/review/[id]/fix.
// The parsing and prompt helpers are pure so they can be unit tested.

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";

// The fixed code is about as long as the original, and the Groq free tier
// allows roughly 8000 tokens per minute (input plus output). Keep it small.
export const MAX_FIX_CHARS = 8000;

export interface FixIssue {
  severity: string;
  line: number | null;
  title: string;
  description: string;
  suggestion: string;
}

export interface FixResult {
  fixedCode: string;
  changes: string[];
}

const FIX_SYSTEM_PROMPT = `You are a senior software engineer fixing code after a review.
You get the original code and the list of issues found in it.
Rewrite the code so the issues are fixed. Rules:
- Keep the same language, structure, names and behaviour wherever the issues do not require a change.
- Make the smallest changes that fix the issues. Do not reformat unrelated lines.
- Do not add explanations or comments about the review inside the code.
- Return the COMPLETE corrected code, not a fragment.

Respond with ONLY valid JSON (no markdown fences, no preamble) in this exact shape:
{
  "fixedCode": "the complete corrected code as a string",
  "changes": ["one short sentence per fix you made"]
}`;

export function buildFixPrompt(code: string, issues: FixIssue[], language?: string | null): string {
  const list = issues.length
    ? issues
        .map(
          (i, n) =>
            `${n + 1}. [${i.severity}]${i.line !== null ? ` line ${i.line}` : ""} ${i.title}: ${i.description} Fix: ${i.suggestion}`
        )
        .join("\n")
    : "No specific issues were listed. Only fix clear bugs or unsafe code.";
  return `Language: ${language || "unknown"}\n\nIssues:\n${list}\n\nOriginal code:\n${code}`;
}

function stripFence(text: string): string {
  return text.replace(/^```[a-zA-Z0-9]*\s*\n?/, "").replace(/\n?```\s*$/, "");
}

export function parseFixResponse(raw: string): FixResult {
  const cleaned = stripFence(raw.trim()).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error("Failed to parse AI fix response as JSON: " + (err as Error).message);
  }
  const obj = parsed as { fixedCode?: unknown; changes?: unknown };
  if (typeof obj.fixedCode !== "string" || obj.fixedCode.trim() === "") {
    throw new Error("The AI did not return any fixed code. Please try again.");
  }
  const changes = Array.isArray(obj.changes)
    ? obj.changes.filter((c): c is string => typeof c === "string" && c.trim() !== "")
    : [];
  // Some models wrap the code string in fences; remove them.
  return { fixedCode: stripFence(obj.fixedCode), changes };
}

export async function generateFix(
  code: string,
  issues: FixIssue[],
  language?: string | null
): Promise<FixResult> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not set. Add it to your .env file.");
  }

  const response = await fetch(GROQ_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: GROQ_MODEL,
      max_tokens: 4000,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: FIX_SYSTEM_PROMPT },
        { role: "user", content: buildFixPrompt(code, issues, language) },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Groq API error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  return parseFixResponse(data?.choices?.[0]?.message?.content ?? "{}");
}
