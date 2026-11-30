// Route tests. The database, the AI calls and GitHub are mocked, so these run
// offline and fast. They check what each route does with a request: status
// codes, who owns the data, and what is passed to the database.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    review: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));
vi.mock("@/lib/groq", () => ({
  reviewCode: vi.fn(),
  isReviewFocus: (v: unknown) => typeof v === "string",
}));
vi.mock("@/lib/github", () => ({ fetchGithubContent: vi.fn() }));
vi.mock("@/lib/fix", async () => {
  const actual = await vi.importActual<typeof import("@/lib/fix")>("@/lib/fix");
  return { ...actual, generateFix: vi.fn() };
});
// No waiting between retries in tests.
vi.mock("@/lib/retry", () => ({ withRetry: <T,>(fn: () => Promise<T>) => fn() }));

import { prisma } from "@/lib/prisma";
import { reviewCode } from "@/lib/groq";
import { fetchGithubContent } from "@/lib/github";
import { generateFix } from "@/lib/fix";
import { resetRateLimits } from "@/lib/rateLimit";
import { POST as reviewPOST } from "../review/route";
import { GET as historyGET } from "../history/route";
import { GET as oneGET, DELETE as oneDELETE } from "../review/[id]/route";
import { POST as fixPOST } from "../review/[id]/fix/route";

const db = prisma.review as unknown as Record<
  "create" | "findMany" | "findFirst" | "deleteMany",
  ReturnType<typeof vi.fn>
>;
const OWNER = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-8888-4777-8666-555555555555";

function req(url: string, init: { method?: string; owner?: string; ip?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.owner) headers.cookie = `acr_owner=${init.owner}`;
  if (init.ip) headers["x-forwarded-for"] = init.ip;
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const fakeResult = {
  summary: "ok",
  language: "JavaScript",
  score: 70,
  issues: [{ severity: "warning", line: 1, title: "t", description: "d", suggestion: "s" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/review", () => {
  it("rejects an empty snippet and an unknown mode", async () => {
    const a = await reviewPOST(req("/api/review", { method: "POST", body: { mode: "snippet", code: "  " } }));
    expect(a.status).toBe(400);
    const b = await reviewPOST(req("/api/review", { method: "POST", body: { mode: "other" } }));
    expect(b.status).toBe(400);
    expect(reviewCode).not.toHaveBeenCalled();
  });

  it("saves a review for a new visitor and sets the owner cookie", async () => {
    vi.mocked(reviewCode).mockResolvedValue(fakeResult as never);
    db.create.mockImplementation(async ({ data }) => ({ id: "r1", ...data }));

    const res = await reviewPOST(req("/api/review", { method: "POST", body: { mode: "snippet", code: "let a=1", focus: "security" } }));
    expect(res.status).toBe(200);
    const saved = db.create.mock.calls[0][0].data;
    expect(saved.ownerId).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved.rawCode).toBe("let a=1");
    expect(reviewCode).toHaveBeenCalledWith("let a=1", undefined, "security");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("acr_owner=");
    expect(cookie.toLowerCase()).toContain("httponly");
  });

  it("keeps the existing visitor id and does not set a new cookie", async () => {
    vi.mocked(reviewCode).mockResolvedValue(fakeResult as never);
    db.create.mockImplementation(async ({ data }) => ({ id: "r1", ...data }));

    const res = await reviewPOST(req("/api/review", { method: "POST", owner: OWNER, body: { mode: "snippet", code: "x" } }));
    expect(db.create.mock.calls[0][0].data.ownerId).toBe(OWNER);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("fetches code from GitHub in github mode", async () => {
    vi.mocked(fetchGithubContent).mockResolvedValue({ content: "diff...", contextLabel: "PR #1" });
    vi.mocked(reviewCode).mockResolvedValue(fakeResult as never);
    db.create.mockImplementation(async ({ data }) => ({ id: "r2", ...data }));

    await reviewPOST(req("/api/review", { method: "POST", body: { mode: "github", githubUrl: " https://github.com/a/b/pull/1 " } }));
    expect(fetchGithubContent).toHaveBeenCalledWith("https://github.com/a/b/pull/1");
    expect(reviewCode).toHaveBeenCalledWith("diff...", "PR #1", "general");
    expect(db.create.mock.calls[0][0].data.sourceRef).toBe("https://github.com/a/b/pull/1");
  });

  it("truncates code longer than 20,000 characters", async () => {
    vi.mocked(reviewCode).mockResolvedValue(fakeResult as never);
    db.create.mockImplementation(async ({ data }) => ({ id: "r3", ...data }));

    await reviewPOST(req("/api/review", { method: "POST", body: { mode: "snippet", code: "a".repeat(25000) } }));
    const sent = vi.mocked(reviewCode).mock.calls[0][0];
    expect(sent.length).toBeLessThan(20100);
    expect(sent).toContain("truncated for review");
  });

  it("returns 429 with Retry-After after 10 reviews in a minute", async () => {
    vi.mocked(reviewCode).mockResolvedValue(fakeResult as never);
    db.create.mockImplementation(async ({ data }) => ({ id: "r", ...data }));
    const send = () => reviewPOST(req("/api/review", { method: "POST", ip: "5.5.5.5", body: { mode: "snippet", code: "x" } }));

    for (let i = 0; i < 10; i++) expect((await send()).status).toBe(200);
    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("returns 500 with the message when the AI call fails", async () => {
    vi.mocked(reviewCode).mockRejectedValue(new Error("Groq API error (413)"));
    const res = await reviewPOST(req("/api/review", { method: "POST", body: { mode: "snippet", code: "x" } }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("413");
    expect(db.create).not.toHaveBeenCalled();
  });
});

describe("GET /api/history", () => {
  it("returns an empty list for a visitor with no cookie, without touching the database", async () => {
    const res = await historyGET(req("/api/history"));
    expect(await res.json()).toEqual({ reviews: [] });
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it("only queries the visitor's own reviews, newest first, max 50", async () => {
    db.findMany.mockResolvedValue([{ id: "a" }]);
    const res = await historyGET(req("/api/history", { owner: OWNER }));
    expect((await res.json()).reviews).toHaveLength(1);
    const args = db.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ ownerId: OWNER });
    expect(args.orderBy).toEqual({ createdAt: "desc" });
    expect(args.take).toBe(50);
  });

  it("returns 500 when the database fails", async () => {
    db.findMany.mockRejectedValue(new Error("down"));
    expect((await historyGET(req("/api/history", { owner: OWNER }))).status).toBe(500);
  });
});

describe("GET and DELETE /api/review/[id]", () => {
  const ctx = { params: { id: "abc" } };

  it("GET returns 404 without a cookie", async () => {
    expect((await oneGET(req("/api/review/abc"), ctx)).status).toBe(404);
    expect(db.findFirst).not.toHaveBeenCalled();
  });

  it("GET looks up by id AND owner, so another visitor's review is a 404", async () => {
    db.findFirst.mockResolvedValue(null);
    const res = await oneGET(req("/api/review/abc", { owner: OTHER }), ctx);
    expect(res.status).toBe(404);
    expect(db.findFirst.mock.calls[0][0].where).toEqual({ id: "abc", ownerId: OTHER });
  });

  it("GET returns the review for its owner, including the code for the viewer", async () => {
    db.findFirst.mockResolvedValue({ id: "abc", score: 80 });
    const res = await oneGET(req("/api/review/abc", { owner: OWNER }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).review.id).toBe("abc");
    expect(db.findFirst.mock.calls[0][0].select.rawCode).toBe(true);
  });

  it("DELETE removes only the owner's review", async () => {
    db.deleteMany.mockResolvedValue({ count: 1 });
    const res = await oneDELETE(req("/api/review/abc", { method: "DELETE", owner: OWNER }), ctx);
    expect(await res.json()).toEqual({ ok: true });
    expect(db.deleteMany.mock.calls[0][0].where).toEqual({ id: "abc", ownerId: OWNER });
  });

  it("DELETE returns 404 when nothing matched or there is no cookie", async () => {
    db.deleteMany.mockResolvedValue({ count: 0 });
    expect((await oneDELETE(req("/api/review/abc", { method: "DELETE", owner: OTHER }), ctx)).status).toBe(404);
    expect((await oneDELETE(req("/api/review/abc", { method: "DELETE" }), ctx)).status).toBe(404);
  });
});

describe("POST /api/review/[id]/fix", () => {
  const ctx = { params: { id: "abc" } };
  const stored = { rawCode: "db.query(q)", issues: fakeResult.issues, language: "JavaScript" };

  it("returns 404 without a cookie or for someone else's review", async () => {
    expect((await fixPOST(req("/api/review/abc/fix", { method: "POST" }), ctx)).status).toBe(404);
    db.findFirst.mockResolvedValue(null);
    expect((await fixPOST(req("/api/review/abc/fix", { method: "POST", owner: OTHER }), ctx)).status).toBe(404);
    expect(db.findFirst.mock.calls[0][0].where).toEqual({ id: "abc", ownerId: OTHER });
    expect(generateFix).not.toHaveBeenCalled();
  });

  it("returns the original and the fixed code", async () => {
    db.findFirst.mockResolvedValue(stored);
    vi.mocked(generateFix).mockResolvedValue({ fixedCode: "db.query(q, [x])", changes: ["Parameterised"] });
    const res = await fixPOST(req("/api/review/abc/fix", { method: "POST", owner: OWNER }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ original: "db.query(q)", fixedCode: "db.query(q, [x])", changes: ["Parameterised"] });
    expect(generateFix).toHaveBeenCalledWith("db.query(q)", stored.issues, "JavaScript");
  });

  it("rejects code over the fix size limit with 400", async () => {
    db.findFirst.mockResolvedValue({ ...stored, rawCode: "a".repeat(8001) });
    const res = await fixPOST(req("/api/review/abc/fix", { method: "POST", owner: OWNER }), ctx);
    expect(res.status).toBe(400);
    expect(generateFix).not.toHaveBeenCalled();
  });

  it("returns 500 when the AI fails", async () => {
    db.findFirst.mockResolvedValue(stored);
    vi.mocked(generateFix).mockRejectedValue(new Error("Groq API error (429)"));
    const res = await fixPOST(req("/api/review/abc/fix", { method: "POST", owner: OWNER }), ctx);
    expect(res.status).toBe(500);
  });

  it("rate limits repeated fix requests", async () => {
    db.findFirst.mockResolvedValue(stored);
    vi.mocked(generateFix).mockResolvedValue({ fixedCode: "x", changes: [] });
    const send = () => fixPOST(req("/api/review/abc/fix", { method: "POST", owner: OWNER, ip: "7.7.7.7" }), ctx);
    for (let i = 0; i < 10; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });
});
