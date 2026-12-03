import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { completeWithFallback, getModels, shouldFallback, DEFAULT_MODELS } from "../llm";
import { reviewCode } from "../groq";

const MAIN = "openai/gpt-oss-120b";
const BACKUP = "openai/gpt-oss-20b";

function ok(content: string) {
  return { ok: true, status: 200, text: async () => "", json: async () => ({ choices: [{ message: { content } }] }) };
}
function fail(status: number, body = "error") {
  return { ok: false, status, text: async () => body, json: async () => ({}) };
}
const opts = { system: "s", user: "u", maxTokens: 100 };
const identity = (raw: string) => raw;

let fetchMock: ReturnType<typeof vi.fn>;
const modelsUsed = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).model);

beforeEach(() => {
  process.env.GROQ_API_KEY = "test-key";
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getModels", () => {
  it("defaults to the main model then the backup", () => {
    expect(getModels(undefined)).toEqual(DEFAULT_MODELS);
    expect(DEFAULT_MODELS).toEqual([MAIN, BACKUP]);
  });
  it("reads a comma separated override and ignores blanks", () => {
    expect(getModels(" a/one , ,b/two ")).toEqual(["a/one", "b/two"]);
    expect(getModels("   ")).toEqual(DEFAULT_MODELS);
  });
});

describe("shouldFallback", () => {
  it("falls back for rate limits, size limits, timeouts, server errors and missing models", () => {
    for (const s of [404, 408, 413, 429, 500, 503]) expect(shouldFallback(s)).toBe(true);
    expect(shouldFallback(400, "The model has been decommissioned")).toBe(true);
  });
  it("does not fall back for a bad key or a bad request", () => {
    for (const s of [401, 403]) expect(shouldFallback(s)).toBe(false);
    expect(shouldFallback(400, "invalid request body")).toBe(false);
  });
});

describe("completeWithFallback", () => {
  it("uses only the main model when it works", async () => {
    fetchMock.mockResolvedValueOnce(ok("hello"));
    const r = await completeWithFallback(opts, identity);
    expect(r).toEqual({ value: "hello", model: MAIN, attempts: 1 });
    expect(modelsUsed()).toEqual([MAIN]);
  });

  it("switches to the backup model after a rate limit", async () => {
    fetchMock.mockResolvedValueOnce(fail(429, "rate limit")).mockResolvedValueOnce(ok("from backup"));
    const r = await completeWithFallback(opts, identity);
    expect(r).toEqual({ value: "from backup", model: BACKUP, attempts: 2 });
    expect(modelsUsed()).toEqual([MAIN, BACKUP]);
  });

  it("switches to the backup after a network error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(ok("x"));
    expect((await completeWithFallback(opts, identity)).model).toBe(BACKUP);
  });

  it("switches to the backup when the answer cannot be parsed", async () => {
    fetchMock.mockResolvedValueOnce(ok("not json")).mockResolvedValueOnce(ok('{"a":1}'));
    const r = await completeWithFallback(opts, (raw) => JSON.parse(raw));
    expect(r.value).toEqual({ a: 1 });
    expect(r.model).toBe(BACKUP);
  });

  it("stops at once on a bad API key", async () => {
    fetchMock.mockResolvedValueOnce(fail(401, "invalid api key"));
    await expect(completeWithFallback(opts, identity)).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports the last error when every model fails", async () => {
    fetchMock.mockResolvedValueOnce(fail(429, "limit A")).mockResolvedValueOnce(fail(503, "busy B"));
    await expect(completeWithFallback(opts, identity)).rejects.toThrow(/All AI models failed.*503.*busy B/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the plain error message when only one model is configured", async () => {
    fetchMock.mockResolvedValueOnce(fail(429, "limit"));
    await expect(completeWithFallback(opts, identity, [MAIN])).rejects.toThrow(/^Groq API error \(429\)/);
  });

  it("requires GROQ_API_KEY", async () => {
    delete process.env.GROQ_API_KEY;
    await expect(completeWithFallback(opts, identity)).rejects.toThrow(/GROQ_API_KEY/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("reviewCode with fallback", () => {
  const review = { summary: "s", language: "JS", score: 50, issues: [] };

  it("still returns a review when the main model is rate limited", async () => {
    fetchMock.mockResolvedValueOnce(fail(429)).mockResolvedValueOnce(ok(JSON.stringify(review)));
    const r = await reviewCode("let a = 1;");
    expect(r.score).toBe(50);
    expect(modelsUsed()).toEqual([MAIN, BACKUP]);
  });

  it("accepts JSON wrapped in a code fence", async () => {
    fetchMock.mockResolvedValueOnce(ok("```json\n" + JSON.stringify(review) + "\n```"));
    expect((await reviewCode("x")).language).toBe("JS");
  });
});
