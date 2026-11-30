import { describe, it, expect } from "vitest";
import { reviewToMarkdown, markdownFilename, type ExportReview } from "../markdown";

const review: ExportReview = {
  source: "snippet",
  sourceRef: null,
  language: "JavaScript",
  summary: "Works but has security problems.",
  score: 42,
  createdAt: "2026-11-30T10:00:00.000Z",
  issues: [
    { severity: "suggestion", line: null, title: "Add comments", description: "Hard to follow.", suggestion: "Document it." },
    { severity: "critical", line: 12, title: "SQL injection", description: "Input is concatenated.", suggestion: "Use parameters." },
  ],
};

describe("reviewToMarkdown", () => {
  const md = reviewToMarkdown(review);

  it("includes the score, language and summary", () => {
    expect(md).toContain("**Score:** 42/100");
    expect(md).toContain("**Language:** JavaScript");
    expect(md).toContain("Works but has security problems.");
  });

  it("lists critical issues before suggestions", () => {
    expect(md.indexOf("SQL injection")).toBeLessThan(md.indexOf("Add comments"));
    expect(md).toContain("### 1. [CRITICAL] SQL injection (line 12)");
    expect(md).toContain("### 2. [SUGGESTION] Add comments");
  });

  it("counts issues by severity", () => {
    expect(md).toContain("1 critical, 0 warning, 1 suggestion");
  });

  it("says so when there are no issues", () => {
    expect(reviewToMarkdown({ ...review, issues: [] })).toContain("No issues found.");
  });

  it("uses the source link when there is one", () => {
    const withRef = reviewToMarkdown({ ...review, sourceRef: "https://github.com/a/b/pull/1" });
    expect(withRef).toContain("https://github.com/a/b/pull/1");
    expect(md).toContain("Pasted snippet");
  });
});

describe("markdownFilename", () => {
  it("builds a safe name from language and date", () => {
    expect(markdownFilename(review)).toBe("code-review-javascript-2026-11-30.md");
    expect(markdownFilename({ ...review, language: "C++ / Objective-C" })).toBe(
      "code-review-c-objective-c-2026-11-30.md"
    );
  });

  it("falls back when language or date is missing", () => {
    expect(markdownFilename({ ...review, language: null, createdAt: "nope" })).toBe("code-review-code.md");
  });
});
